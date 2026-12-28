<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\LendBook;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Definition\IdempotencyMode;
use Padosoft\OpenApi\Definition\SubjectRef;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Books\Errors\BookAlreadyLent;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class LendBookEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.lend',
            method: 'POST',
            path: '/books/{book_id}/loans',
            handler: LendBookHandler::class,
            input: LendBookInput::class,
            agent: Agent::write('Lend book {/params/book_id} to member {/body/member_id} for {/body/days} days'),
            scopes: ['loans:write'],
            paramsSchema: 'books.lend.params.json',
            headersSchema: 'books.lend.headers.json',
            bodySchema: 'books.lend.body.json',
            bodyRequired: true,
            responses: [201 => 'Loan.json'],
            proposalSchema: 'Proposal.json',
            idempotency: IdempotencyMode::Required,
            subject: new SubjectRef('book', 'book_id'),
            errors: [BookAlreadyLent::class],
        );
    }
}
