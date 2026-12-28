<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\LendBook;

use Padosoft\OpenApi\Http\RequestContext;

/**
 * Lend a book
 *
 * Lends a book to a member.
 */
interface LendBookHandler
{
    public function handle(LendBookInput $input, RequestContext $context): LendBookReply;
}
