<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\DeleteBook;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Definition\SubjectRef;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class DeleteBookEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.delete',
            method: 'DELETE',
            path: '/books/{book_id}',
            handler: DeleteBookHandler::class,
            input: DeleteBookInput::class,
            agent: Agent::closed('Only people and services remove books.'),
            scopes: ['books:delete'],
            paramsSchema: 'books.delete.params.json',
            responses: [204 => null],
            ifMatch: true,
            subject: new SubjectRef('book', 'book_id'),
        );
    }
}
